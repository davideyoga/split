import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { EXPENSE_BATCH, ExtraRateLimit } from '../rate-limit/rate-limit.rules';
import { CreateExpenseBatchDto } from './dto/create-expense-batch.dto';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { ExpenseService } from './expense.service';

// whitelist: i campi che i DTO non dichiarano (per esempio `createdDate`, che
// imposta solo il DB) vengono scartati prima di arrivare al service.
const validation = new ValidationPipe({ whitelist: true });

// Impostato da SessionAuthGuard.
type AuthRequest = Request & { user: AuthUser };

@Controller('expense')
export class ExpenseController {
  constructor(private readonly expenseService: ExpenseService) {}

  @Get()
  @UseGuards(SessionAuthGuard)
  findMine(@Req() request: Request) {
    const user = request['user'] as AuthUser;
    return this.expenseService.findMine(user.publicId);
  }

  @Get('group/:publicId')
  @UseGuards(SessionAuthGuard)
  findByGroup(@Req() request: Request, @Param('publicId') publicId: string) {
    const user = request['user'] as AuthUser;
    return this.expenseService.findByGroup(user.publicId, publicId);
  }

  @Get(':publicId')
  @UseGuards(SessionAuthGuard)
  findOne(@Req() request: Request, @Param('publicId') publicId: string) {
    const user = request['user'] as AuthUser;
    return this.expenseService.findOne(user.publicId, publicId);
  }

  // Chi ha modificato la spesa, quando e cosa e' cambiato.
  @Get(':publicId/history')
  @UseGuards(SessionAuthGuard)
  findHistory(@Req() request: AuthRequest, @Param('publicId') publicId: string) {
    return this.expenseService.findHistory(request.user.publicId, publicId);
  }

  @Post()
  @UseGuards(SessionAuthGuard)
  create(@Req() request: Request, @Body(validation) dto: CreateExpenseDto) {
    const creator = request['user'] as AuthUser;
    return this.expenseService.create(creator.publicId, dto);
  }

  // Tutte o nessuna, in una transazione (vedi ExpenseService.createMany).
  @Post('batch')
  @UseGuards(SessionAuthGuard)
  @ExtraRateLimit(EXPENSE_BATCH)
  createMany(
    @Req() request: Request,
    @Body(validation) dto: CreateExpenseBatchDto,
  ) {
    const creator = request['user'] as AuthUser;
    return this.expenseService.createMany(creator.publicId, dto.expenses);
  }

  @Patch(':publicId')
  @UseGuards(SessionAuthGuard)
  update(
    @Req() request: Request,
    @Param('publicId') publicId: string,
    @Body(validation) dto: UpdateExpenseDto,
  ) {
    const user = request['user'] as AuthUser;
    return this.expenseService.update(user.publicId, publicId, dto);
  }

  @Delete(':publicId')
  @HttpCode(204)
  @UseGuards(SessionAuthGuard)
  remove(@Req() request: Request, @Param('publicId') publicId: string) {
    const user = request['user'] as AuthUser;
    return this.expenseService.remove(user.publicId, publicId);
  }
}
