import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { CreateGroupRequestDto } from './dto/create-group-request.dto';
import { GroupRequestService } from './group-request.service';

type AuthRequest = Request & { user: AuthUser };

const validation = new ValidationPipe({ whitelist: true });

// Richieste di entrare in un gruppo (2026-11-29). Quelle viste dai membri
// stanno sotto /group/:publicId come le altre rotte del gruppo; quelle viste
// da chi e' invitato sotto /group-request, perche' lui il gruppo non lo apre.
@Controller()
@UseGuards(SessionAuthGuard)
export class GroupRequestController {
  constructor(private readonly groupRequestService: GroupRequestService) {}

  @Get('group/:publicId/requests')
  pending(@Req() request: AuthRequest, @Param('publicId') publicId: string) {
    return this.groupRequestService.pending(request.user.publicId, publicId);
  }

  @Post('group/:publicId/requests')
  invite(
    @Req() request: AuthRequest,
    @Param('publicId') publicId: string,
    @Body(validation) dto: CreateGroupRequestDto,
  ) {
    return this.groupRequestService.invite(request.user.publicId, publicId, dto.userPublicId);
  }

  @Delete('group/:publicId/requests/:userPublicId')
  @HttpCode(204)
  async cancel(
    @Req() request: AuthRequest,
    @Param('publicId') publicId: string,
    @Param('userPublicId') userPublicId: string,
  ) {
    await this.groupRequestService.cancel(request.user.publicId, publicId, userPublicId);
  }

  @Get('group-request')
  mine(@Req() request: AuthRequest) {
    return this.groupRequestService.mine(request.user.publicId);
  }

  @Get('group-request/:groupPublicId')
  one(@Req() request: AuthRequest, @Param('groupPublicId') groupPublicId: string) {
    return this.groupRequestService.one(request.user.publicId, groupPublicId);
  }

  @Post('group-request/:groupPublicId/accept')
  @HttpCode(200)
  accept(@Req() request: AuthRequest, @Param('groupPublicId') groupPublicId: string) {
    return this.groupRequestService.accept(request.user.publicId, groupPublicId);
  }

  @Post('group-request/:groupPublicId/decline')
  @HttpCode(204)
  async decline(@Req() request: AuthRequest, @Param('groupPublicId') groupPublicId: string) {
    await this.groupRequestService.decline(request.user.publicId, groupPublicId);
  }
}
