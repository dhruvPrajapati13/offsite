import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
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
    // Per-IP limits, only on the routes that ask for them (sign-in and sign-up).
    ThrottlerModule.forRoot({ throttlers: [{ limit: 60, ttl: minutes(1) }], errorMessage: 'Too many attempts. Wait a minute and try again.' }),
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
export class AppModule {}
