// The weekly analysis is now the daily channel manager (manager.js, run by publish.js); Sunday's job runs it once more.
import { manage } from './manager.js';
await manage();
