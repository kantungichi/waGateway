import { Global, Module } from '@nestjs/common';
import { EncryptionService } from '../crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';

@Global()
@Module({
  providers: [
    PrismaService,
    AuditService,
    // Konstruktor EncryptionService membaca ENCRYPTION_KEY; dibuat lewat factory agar DI tidak menebak parameternya.
    { provide: EncryptionService, useFactory: () => new EncryptionService() },
  ],
  exports: [PrismaService, AuditService, EncryptionService],
})
export class CoreModule {}
