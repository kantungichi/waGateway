import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CoreModule } from './common/core.module';
import { EventsModule } from './events/events.module';
import { SettingsModule } from './settings/settings.module';

@Module({ imports: [CoreModule, SettingsModule, EventsModule, AuthModule, AdminModule] })
export class AppModule {}
