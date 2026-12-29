import { UnprocessableEntityException, ValidationError, ValidationPipe } from '@nestjs/common';

export function flattenValidationErrors(errors: ValidationError[], parent = ''): string[] {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {});
    const nested = e.children?.length ? flattenValidationErrors(e.children, path) : [];
    return [...own, ...nested];
  });
}

// Invalid input -> 422 with a flat list of messages: { errorDetail: { errors: ["per_page must not be greater than 100"] } }
export class CustomValidationPipe extends ValidationPipe {
  constructor() {
    super({
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      transform: true,
      exceptionFactory: (errors) =>
        new UnprocessableEntityException({
          message: 'Validation failed',
          errors: flattenValidationErrors(errors),
        }),
    });
  }
}
