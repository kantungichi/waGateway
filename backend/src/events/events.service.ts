import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

/** Event real-time ke dashboard (FR-C4) lewat SSE. */
export type AppEvent =
  | { type: 'message.new'; chatId: number; sessionId: string; message: unknown }
  | { type: 'message.ack'; chatId: number; waMessageId: string; ack: number }
  | { type: 'message.reaction'; chatId: number; waMessageId: string; reactions: Record<string, string> }
  | { type: 'chat.updated'; chatId: number; sessionId: string }
  | { type: 'session.status'; sessionId: string; status: string; detail?: string }
  | { type: 'session.qr'; sessionId: string; qr: string }
  | { type: 'session.pairing_code'; sessionId: string; code: string }
  | { type: 'action.updated'; actionId: number; sessionId: string; status: string }
  | { type: 'alert'; level: 'warning' | 'error'; code: string; sessionId?: string; detail?: unknown };

@Injectable()
export class EventsService {
  private readonly subject = new Subject<AppEvent>();

  emit(e: AppEvent) {
    this.subject.next(e);
  }

  stream(): Observable<AppEvent> {
    return this.subject.asObservable();
  }
}
