import { applyDecorators, Controller, UseGuards } from '@nestjs/common';

import { StaffGuard } from '../access/staff-guard.js';

/** Every address of the panel starts here; the web and its files use the rest. */
export const PANEL_API = 'api/panel';

/** A controller of the panel, with its session already checked. Use it instead of `Controller`. */
export function PanelController(path: string): ClassDecorator {
  return applyDecorators(Controller(`${PANEL_API}/${path}`), UseGuards(StaffGuard));
}
