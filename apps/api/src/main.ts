import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule, ObserveInstrument } from './app.module.js';
import { config } from './config.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  // The web app calls the API through its own /api proxy, so CORS is only needed for direct calls.
  app.enableCors({ origin: config.webOrigin, credentials: true });
  app.enableShutdownHooks();

  if (config.apiDocs) {
    const docs = new DocumentBuilder()
      .setTitle('Offsite API')
      .setDescription('Construction management API')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, docs));
  }

  await app.listen(config.port);
}
// Not awaited: on Vercel, app.listen() is taken over by the platform and never resolves,
// so awaiting it here would keep the module from finishing loading and every request would hang.
void bootstrap();
