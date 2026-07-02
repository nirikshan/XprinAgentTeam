-- One-time local development setup for XprinAgentTeam.
-- Run as root:  mariadb < scripts/mariadb-init.sql
-- (Tables are created automatically by the API on first boot.)

CREATE DATABASE IF NOT EXISTS xprin
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'xprin'@'localhost' IDENTIFIED BY 'xprin';
CREATE USER IF NOT EXISTS 'xprin'@'127.0.0.1' IDENTIFIED BY 'xprin';
GRANT ALL PRIVILEGES ON xprin.* TO 'xprin'@'localhost';
GRANT ALL PRIVILEGES ON xprin.* TO 'xprin'@'127.0.0.1';
FLUSH PRIVILEGES;
