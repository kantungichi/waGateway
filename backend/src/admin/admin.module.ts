import { Module } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { AnthropicProvider } from '../agent/anthropic.provider';
import { LLM_PROVIDER } from '../agent/llm-provider';
import { CostsService } from '../costs/costs.service';
import { InboxController } from '../inbox/inbox.controller';
import { MediaController } from '../inbox/media.controller';
import { IngestService } from '../ingest/ingest.service';
import { ActionsController } from '../school/actions.controller';
import { ActionsService } from '../school/actions.service';
import { ConnectionsController } from '../school/connections.controller';
import { SchoolService } from '../school/school.service';
import { ToolsService } from '../school/tools.service';
import { OutboxService } from '../whatsapp/outbox.service';
import { SessionManager } from '../whatsapp/session-manager.service';
import { HealthController } from './health.controller';
import { PersonaController } from './persona.controller';
import { RulesController } from './rules.controller';
import { SessionsController } from './sessions.controller';
import { SettingsController } from './settings.controller';

/** Inti gateway: sesi WA, ingest, agent, biaya, dan API dashboard. */
@Module({
  providers: [SessionManager, OutboxService, IngestService, AgentService, CostsService, SchoolService, ActionsService, ToolsService, { provide: LLM_PROVIDER, useClass: AnthropicProvider }],
  controllers: [InboxController, MediaController, SessionsController, RulesController, PersonaController, SettingsController, HealthController, ConnectionsController, ActionsController],
})
export class AdminModule {}
