import { Module } from '@nestjs/common';
import { TeamController } from './team.controller.js';
import { LeaveController } from './leave.controller.js';
import { SelfController } from './self.controller.js';
import { LeaveService } from './leave.service.js';

/** Milestone 3: Team Schedule (staff, shifts, roster, staff attendance, punch in/out, leave, holidays). */
@Module({
  // SelfController and LeaveController ("me/…" routes) come before TeamController's parameterised routes.
  controllers: [SelfController, LeaveController, TeamController],
  providers: [LeaveService],
})
export class TeamModule {}
