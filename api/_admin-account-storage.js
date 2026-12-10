'use strict';

const { createAdminAccounts } = require('./_admin-accounts');
const { createAdminAccountsMysql } = require('./_admin-accounts-mysql');

function mysqlOptionsFromEnvironment(environment, { initializeSchema = false } = {}) {
  const encryptionKey = environment.TRACKER_ACCOUNT_ENCRYPTION_KEY;
  if (!encryptionKey) {
    throw new Error('TRACKER_ACCOUNT_ENCRYPTION_KEY must be configured for MySQL account storage');
  }
  if (!environment.TRACKER_MYSQL_PASSWORD) {
    throw new Error('TRACKER_MYSQL_PASSWORD must be configured for MySQL account storage');
  }

  const connectionLimit = Number(environment.TRACKER_MYSQL_CONNECTION_LIMIT || 8);
  if (!Number.isInteger(connectionLimit) || connectionLimit < 1 || connectionLimit > 32) {
    throw new Error('TRACKER_MYSQL_CONNECTION_LIMIT must be an integer from 1 to 32');
  }

  return {
    encryptionKey,
    initializeSchema,
    connection: {
      socketPath: environment.TRACKER_MYSQL_SOCKET || '/run/mysqld/mysqld.sock',
      user: environment.TRACKER_MYSQL_USER || 'porttracker',
      password: environment.TRACKER_MYSQL_PASSWORD,
      database: environment.TRACKER_MYSQL_DATABASE || 'port_tracker',
      waitForConnections: true,
      connectionLimit,
      queueLimit: 0,
      supportBigNumbers: true,
      bigNumberStrings: true,
    },
  };
}

function createAdminAccountStore({
  environment = process.env,
  createJsonStore = createAdminAccounts,
  createMysqlStore = createAdminAccountsMysql,
} = {}) {
  const storage = environment.TRACKER_ACCOUNT_STORAGE || 'json';
  if (storage === 'mysql') {
    return createMysqlStore(mysqlOptionsFromEnvironment(environment));
  }
  if (storage !== 'json') {
    throw new Error('TRACKER_ACCOUNT_STORAGE must be json or mysql');
  }

  const filePath = environment.TRACKER_ACCOUNT_FILE;
  if (!filePath) return null;
  return createJsonStore({
    filePath,
    confirmedInitialOwner: environment.TRACKER_CONFIRMED_INITIAL_OWNER,
  });
}

module.exports = { createAdminAccountStore, mysqlOptionsFromEnvironment };
