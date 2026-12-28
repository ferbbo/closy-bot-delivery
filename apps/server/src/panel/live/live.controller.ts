import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  Get,
  Inject,
  type OnModuleDestroy,
  Req,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';

import { AppLogger } from '../../platform/logging/app-logger.js';
import { PanelAccess, type StaffSession } from '../access/panel-access.js';
import { CurrentStaff, sessionTokenOf } from '../access/staff-guard.js';
import type { LiveEvent } from '../api/live.js';
import { PanelController } from '../http/panel-controller.js';
import { LiveAlerts } from './live-alerts.js';
import { LIVE_TIMES, type LiveTimes } from './live-times.js';

/** What a tablet may have waiting. One that reads nothing for so long is better cut: it comes back. */
const WAITING_BYTES_LIMIT = 64 * 1024;

/** The alerts as Server-Sent Events. Each message is a `LiveEvent`. */
@PanelController('live')
export class LiveController implements OnModuleDestroy {
  private readonly logger: AppLogger;
  /** How to end each open connection. */
  private readonly open = new Set<() => void>();
  private isStopping = false;

  constructor(
    private readonly live: LiveAlerts,
    private readonly access: PanelAccess,
    @Inject(LIVE_TIMES) private readonly times: Pick<LiveTimes, 'beatMs'>,
    logger: AppLogger,
  ) {
    this.logger = logger.for(LiveController.name);
  }

  /** A connection that never ends does not let the server close. The web opens another one. */
  onModuleDestroy(): void {
    this.isStopping = true;
    for (const end of [...this.open]) {
      end();
    }
  }

  @Get()
  stream(
    @CurrentStaff() staff: StaffSession,
    @Req() request: IncomingMessage,
    @Res() response: ServerResponse,
  ): void {
    if (this.isStopping) {
      throw new ServiceUnavailableException();
    }
    if (response.destroyed) {
      // They left while the session was being checked: nothing would tell us again.
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      // Otherwise the server would wait for another request of a connection that is over.
      connection: 'close',
      // A proxy that keeps the alerts until it has enough of them would make them late.
      'x-accel-buffering': 'no',
    });

    const write = (text: string): void => {
      if (response.writableLength > WAITING_BYTES_LIMIT) {
        response.destroy();
      } else if (!response.writableEnded) {
        // After the end, the last alerts are of nobody: writing them would be an error.
        response.write(text);
      }
    };
    const stopListening = this.live.listen(staff.restaurantId, (event: LiveEvent) => {
      write(`data: ${JSON.stringify(event)}\n\n`);
    });
    const beats = setInterval(() => {
      void this.isStillIn(request).then((isIn) => {
        if (isIn) {
          // An event and not a comment: the web cannot see comments, and it needs to know that
          // the connection is alive (D-153).
          write('event: beat\ndata: 0\n\n');
        } else {
          response.end();
        }
      });
    }, this.times.beatMs);
    const end = () => response.end();
    this.open.add(end);
    response.on('close', () => {
      stopListening();
      clearInterval(beats);
      this.open.delete(end);
    });
  }

  /** If nobody can tell, no: the web comes back, and then the guard decides. */
  private async isStillIn(request: IncomingMessage): Promise<boolean> {
    try {
      return (await this.access.sessionOf(sessionTokenOf(request) ?? '')) !== null;
    } catch (error) {
      this.logger.error('No se pudo comprobar una sesión: se corta su conexión', {}, error);
      return false;
    }
  }
}
