#!/bin/sh
# The application uses a database-specific non-superuser.
set -eu
psql -X -v ON_ERROR_STOP=1 -U postgres -d heritage <<'SQL'
\getenv app APP_PASSWORD
CREATE ROLE heritage LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app';
REVOKE ALL ON DATABASE heritage FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE heritage TO heritage;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO heritage;
ALTER SCHEMA public OWNER TO heritage;
SQL
