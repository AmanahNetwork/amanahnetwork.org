import 'dotenv/config';

const mongoUri = (process.env.MONGO_URI || '').trim();
if (!mongoUri) {
  throw new Error('MONGO_URI is required for migrate-mongo.');
}

const config = {
  mongodb: {
    url: mongoUri,
    options: {
      serverSelectionTimeoutMS: 15000
    }
  },
  migrationsDir: 'migrations',
  changelogCollectionName: 'migrations_changelog',
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'esm'
};

export default config;
