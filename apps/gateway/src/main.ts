import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { GatewayModule } from './gateway.module';
import { HttpExceptionFilter } from 'libs/filters';
import { TransformInterceptor } from 'libs/interceptors';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { json, urlencoded } from 'express';

async function bootstrap() {
  const app = await NestFactory.create(GatewayModule);
  app.use(json({ limit: '10mb' }));
  app.use(urlencoded({ extended: true, limit: '10mb' }));

  // 1. Security Middlewares
  app.use(helmet());
  app.enableCors();

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: process.env.RATE_LIMIT_MAX
        ? Number(process.env.RATE_LIMIT_MAX)
        : process.env.NODE_ENV === 'production'
        ? 2000
        : 10000, // Generous limit for development & multi-app testing
      skip: (req) => {
        // Skip rate-limiting in local development or for localhost/loopback
        if (process.env.NODE_ENV !== 'production') {
          return true;
        }
        // Never lock out admin routes
        if (req.path.startsWith('/admin')) {
          return true;
        }
        return false;
      },
      message: {
        success: false,
        data: null,
        message: 'Too many requests, please try again later.',
        error: {
          statusCode: 429,
          message: 'Too many requests, please try again later.',
        },
      },
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  // 2. Global Pipes, Filters & Interceptors
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new TransformInterceptor());

  // 3. Swagger OpenAPI Documentation
  const config = new DocumentBuilder()
    .setTitle('PickAm API System')
    .setDescription('API Gateway documenting all public-facing services (User, Wallet, Order, Admin, Notifications).')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  // 4. Port Bootstrapping
  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT') || 3000;

  await app.listen(port);
  console.log(`API Gateway is running on: http://localhost:${port}`);
  console.log(`OpenAPI documentation available at: http://localhost:${port}/docs`);
}
bootstrap();
