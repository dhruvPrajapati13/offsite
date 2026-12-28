import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { rateLimit } from 'express-rate-limit';
import { createObserveModule } from '@nestjs/observe';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthGuard } from './common/guards.js';
import { UnitOfWorkInterceptor } from './common/unit-of-work.interceptor.js';
import { AppExceptionFilter, createValidationPipe } from './common/http.js';
import { AuthController } from './auth/auth.controller.js';
import { GoogleController } from './auth/google.controller.js';
import { GoogleService } from './auth/google.service.js';
import { AuthService } from './auth/auth.service.js';
import { LoginLimiter } from './auth/login-limiter.service.js';
import { CompaniesController } from './companies/companies.controller.js';
import { MastersController } from './masters/masters.controller.js';
import { RolesController } from './roles/roles.controller.js';
import { MembersController } from './members/members.controller.js';
import { InvitationsService } from './members/invitations.service.js';
import { ProjectsController } from './projects/projects.controller.js';
import { FilesController } from './files/files.controller.js';
import { HealthController } from './health.controller.js';
import { PartiesController } from './parties/parties.controller.js';
import { TransactionsController } from './transactions/transactions.controller.js';
import { TasksController } from './tasks/tasks.controller.js';
import { TasksService } from './tasks/tasks.service.js';
import { TodosController } from './todos/todos.controller.js';
import { TodosService } from './todos/todos.service.js';
import { AttendanceController } from './attendance/attendance.controller.js';
import { DrawingsController } from './drawings/drawings.controller.js';
import { ApprovalsController } from './approvals/approvals.controller.js';
import { AuditController } from './audit/audit.controller.js';
import { CoreModule } from './core.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { TeamModule } from './team/team.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { MaterialsModule } from './materials/materials.module.js';
import { BoqModule } from './boq/boq.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { EquipmentModule } from './equipment/equipment.module.js';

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
    CoreModule,
    FinanceModule,
    TeamModule,
    PayrollModule,
    DashboardModule,
    ReportsModule,
    MaterialsModule,
    BoqModule,
    OrdersModule,
    EquipmentModule,
  ],
  controllers: [
    HealthController,
    AuthController,
    GoogleController,
    CompaniesController,
    MastersController,
    RolesController,
    MembersController,
    ProjectsController,
    FilesController,
    PartiesController,
    TransactionsController,
    TasksController,
    TodosController,
    AttendanceController,
    DrawingsController,
    ApprovalsController,
    AuditController,
  ],
  providers: [
    AuthService,
    LoginLimiter,
    GoogleService,
    InvitationsService,
    TasksService,
    TodosService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: UnitOfWorkInterceptor },
    { provide: APP_FILTER, useClass: AppExceptionFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Separate per-IP counters for each action. LoginLimiter also limits attempts per account.
    const postLimits = {
      'google/finish': 30,
      login: 60,
      invitation: 60,
      'invitation/accept': 20,
      register: 20,
      'register/verify': 20,
      'register/resend': 20,
      'forgot-password': 20,
      'reset-password': 20,
    };
    const applyLimit = (method: RequestMethod, action: string, limit: number) => {
      const limiter = rateLimit({
        windowMs: 60_000,
        limit,
        message: { statusCode: 429, message: 'Too many attempts. Wait a minute and try again.' },
      });
      consumer.apply(limiter).forRoutes({ path: `auth/${action}`, method });
    };
    for (const [action, limit] of Object.entries(postLimits)) applyLimit(RequestMethod.POST, action, limit);
    for (const action of ['google', 'google/callback', 'google/pending']) applyLimit(RequestMethod.GET, action, 30);
  }
}
