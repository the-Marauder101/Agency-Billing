#!/usr/bin/env bash
# Prints SQL that runs a schema or migration file inside one business's own Postgres schema,
# for businesses that share a Supabase project (SUPABASE_SCHEMA). Paste the output in the SQL Editor.
#   scripts/business-sql.sh acme supabase/schema.sql
set -euo pipefail
name=${1:-}; file=${2:-}
[[ $name =~ ^[a-z][a-z0-9_]{1,30}$ && $name != public && $name != pg_* && -f $file ]] || {
  echo "usage: $0 <schema: lowercase letters, digits, _> <file.sql>" >&2; exit 1; }
cat <<SQL
begin;
create schema if not exists $name;
set local search_path = $name, extensions;
SQL
cat "$file"
cat <<SQL

-- Only the server (service_role) may use this schema.
grant usage on schema $name to service_role;
grant all on all tables in schema $name to service_role;
grant all on all sequences in schema $name to service_role;
-- Pin every function to this schema, so it can never touch another business's tables.
do \$pin\$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = '$name'::regnamespace loop
    execute format('alter function %s set search_path = $name, extensions', f.sig);
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end \$pin\$;
commit;
notify pgrst, 'reload schema';
SQL
