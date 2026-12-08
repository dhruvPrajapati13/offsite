import { Module } from '@nestjs/common';
import { TeamController } from './team.controller.js';
import { LeaveController } from './leave.controller.js';
import { LeaveService } from './leave.service.js';

/** Milestone 3: Team Schedule (staff, shifts, roster, staff attendance, punch in/out, leave, holidays). */
@Module({
  controllers: [LeaveController, TeamController],
  providers: [LeaveService],
})
export class TeamModule {}
