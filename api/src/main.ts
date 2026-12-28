import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Audit Step 5 (deferred until real write endpoints existed): whitelist
  // strips unknown DTO properties; forbidNonWhitelisted rejects the
  // request instead of silently dropping them. CORS is scoped to the Vite
  // dev server's origin rather than left wide open.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173' });
  app.setGlobalPrefix('api');
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`SwipeSmart API listening on http://localhost:${port}`);
}

bootstrap();
