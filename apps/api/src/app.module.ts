import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { createObserveModule } from '@nestjs/observe';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthGuard } from './common/guards.js';
import { AppExceptionFilter, createValidationPipe } from './common/http.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { CompaniesController } from './companies/companies.controller.js';
import { MastersController } from './masters/masters.controller.js';
import { RolesController } from './roles/roles.controller.js';
import { MembersController } from './members/members.controller.js';
import { ProjectsController } from './projects/projects.controller.js';
import { FilesController } from './files/files.controller.js';
import { FilesService } from './files/files.service.js';
import { StorageService } from './files/storage.service.js';
import { HealthController } from './health.controller.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Sends nothing until linked with `npx @nestjs/observe link` (writes OBSERVE_APP_KEY to .env).
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    JwtModule.register({ global: true }),
    PrismaModule,
  ],
  controllers: [
    HealthController,
    AuthController,
    CompaniesController,
    MastersController,
    RolesController,
    MembersController,
    ProjectsController,
    FilesController,
  ],
  providers: [
    AuthService,
    FilesService,
    StorageService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: AppExceptionFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
  ],
})
export class AppModule {}
