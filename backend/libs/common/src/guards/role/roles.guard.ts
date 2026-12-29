import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../type/enums/common.enums';
import type { ExtendedRequest } from '../../type/interfaces/common.interface';
import { ROLES_KEY } from './roles.decorator';

// Routes without @Roles(...) are open. Authentication (setting req.user) arrives in Part 3.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length) return true;

    const { user } = context.switchToHttp().getRequest<ExtendedRequest>();
    if (user && required.includes(user.role)) return true;
    throw new ForbiddenException('You do not have access to this resource');
  }
}
