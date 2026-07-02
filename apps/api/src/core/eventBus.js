import { EventEmitter } from 'node:events';

/**
 * In-process event bus. Every domain event flows through here; the realtime
 * layer subscribes and fans out to WebSocket clients, and monitorService
 * persists events for the timeline. When the API splits into multiple
 * processes, this is the seam where Redis pub/sub (or NATS) slots in —
 * the emit/subscribe contract stays identical.
 */
class Bus extends EventEmitter {}
export const bus = new Bus();
bus.setMaxListeners(100);
