import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
/** Endpoint tanpa login (login, setup awal, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
