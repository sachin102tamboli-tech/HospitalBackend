import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { z } from 'zod';

const envFilePath = process.env.DOTENV_CONFIG_PATH
  ?? (existsSync('.env') ? '.env' : 'HSM_atlas-credentials.env');
dotenv.config({ path: envFilePath });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  CORS_ORIGINS: z.string().default('http://localhost:4200,https://hms-front-end-tau.vercel.app'),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false'),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  SMTP_FROM: z.string().default('')
}).superRefine((values, context) => {
  const smtpValues = [values.SMTP_HOST, values.SMTP_USER, values.SMTP_PASSWORD, values.SMTP_FROM];
  const partiallyConfigured = smtpValues.some(Boolean) && (!values.SMTP_HOST || !values.SMTP_FROM);
  if (partiallyConfigured || Boolean(values.SMTP_USER) !== Boolean(values.SMTP_PASSWORD)) {
    context.addIssue({
      code: 'custom',
      message: 'Configure SMTP_HOST and SMTP_FROM, and provide both SMTP_USER and SMTP_PASSWORD or neither'
    });
  }
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  throw new Error(`Invalid environment configuration: ${result.error.message}`);
}

export const env = {
  ...result.data,
  CORS_ORIGINS: result.data.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
  SMTP_SECURE: result.data.SMTP_SECURE === 'true'
};
