-- The customer's database, as an admin would prepare it for AegisLease:
-- a CREATEROLE login that isn't a superuser, with grant rights on one schema only.
CREATE SCHEMA app;
CREATE TABLE app.orders (id serial PRIMARY KEY, quantity integer NOT NULL);
INSERT INTO app.orders (quantity) VALUES (1), (2);
CREATE SCHEMA private_data;
CREATE TABLE private_data.internal_notes (id integer);

CREATE ROLE aegis_connector LOGIN PASSWORD 'rehearsal_connector_fixture'
  CREATEROLE NOSUPERUSER NOCREATEDB NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE orders TO aegis_connector WITH GRANT OPTION;
GRANT USAGE ON SCHEMA app TO aegis_connector WITH GRANT OPTION;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO aegis_connector WITH GRANT OPTION;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO aegis_connector WITH GRANT OPTION;
