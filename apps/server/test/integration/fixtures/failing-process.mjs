// A process that fails while it handles what a customer wrote, to prove that the logs do not tell.
import { Controller, Get, Module } from '@nestjs/common';

import { AppLogger } from '../../../dist/platform/logging/app-logger.js';
import { runProcess } from '../../../dist/platform/process/run-process.js';

const fail = () => new Error(process.env.FAILURE_TEXT);

class FailingController {
  constructor(logger) {
    this.logger = logger.for('FailingController');
  }
  handled() {
    this.logger.error('No se atendió el mensaje', { phone: process.env.FAILURE_PHONE }, fail());
  }
  unhandled() {
    throw fail();
  }
  lost() {
    void Promise.reject(fail());
  }
}
Controller()(FailingController);
Reflect.defineMetadata('design:paramtypes', [AppLogger], FailingController);
for (const name of ['handled', 'unhandled', 'lost']) {
  Get(name)(
    FailingController.prototype,
    name,
    Object.getOwnPropertyDescriptor(FailingController.prototype, name),
  );
}

class FailingModule {}
Module({ controllers: [FailingController] })(FailingModule);

await runProcess('api', FailingModule);
