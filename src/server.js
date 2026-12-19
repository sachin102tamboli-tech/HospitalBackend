import app from './app.js';
import { env } from './config/env.js';
import { connectDatabase } from './config/database.js';

try {
  await connectDatabase();
  app.listen(env.PORT, () => {
    console.log(`Hospital Management API listening on port ${env.PORT}`);
  });
} catch (error) {
  console.error('Failed to start the API:', error);
  process.exitCode = 1;
}
