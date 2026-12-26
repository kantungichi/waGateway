import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { config as loadEnv } from 'dotenv';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { REPO_ROOT } from './common/paths';

// .env hanya berisi yang dibutuhkan sebelum DB terbaca (FR-J6); dibaca sebelum provider dibuat.
loadEnv({ path: join(REPO_ROOT, '.env'), quiet: true });

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // Di belakang reverse proxy (HTTPS) agar req.secure dan req.ip benar.
  // Docker: nginx berada di jaringan privat, jadi TRUST_PROXY=loopback,uniquelocal.
  app.getHttpAdapter().getInstance().set('trust proxy', process.env.TRUST_PROXY ?? 'loopback');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3100);
  // Default hanya lokal; dashboard v1 tidak dibuka ke internet (PRD § Keamanan).
  const host = process.env.HOST ?? '127.0.0.1';
  await app.listen(port, host);
  console.log(`WA AI Gateway berjalan di http://${host}:${port}/api`);
}

void bootstrap();
