import { Controller, type MessageEvent, Sse } from '@nestjs/common';
import { interval, map, merge, type Observable } from 'rxjs';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse()
  stream(): Observable<MessageEvent> {
    // Ping berkala agar koneksi tidak diputus proxy.
    const ping = interval(25_000).pipe(map(() => ({ type: 'ping', data: {} }) as MessageEvent));
    const events = this.events.stream().pipe(map((e) => ({ type: e.type, data: e }) as MessageEvent));
    return merge(events, ping);
  }
}
