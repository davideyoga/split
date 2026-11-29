import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GroupModule } from '../group/group.module';
import { NotificationModule } from '../notification/notification.module';
import { PrismaService } from '../prisma/prisma.service';
import { GroupRequestController } from './group-request.controller';
import { GroupRequestService } from './group-request.service';

@Module({
  imports: [AuthModule, GroupModule, NotificationModule],
  controllers: [GroupRequestController],
  providers: [GroupRequestService, PrismaService],
})
export class GroupRequestModule {}
