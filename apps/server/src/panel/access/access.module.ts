import { Global, Module } from '@nestjs/common';

/**
 * Global, because `StaffGuard` asks for `PanelAccess` from the module of each screen. M9.1 provides
 * it here; until then no route of the panel can start (D-45).
 */
@Global()
@Module({})
export class AccessModule {}
