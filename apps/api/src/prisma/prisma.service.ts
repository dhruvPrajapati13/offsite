import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import { unitOfWork } from '../common/unit-of-work.js';
import { config } from '../config.js';

/**
 * The database. During a write request every query goes through that request's transaction (see unit-of-work), so
 * services just use `this.prisma`; a `$transaction` inside one joins it instead of opening another.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
    // Returned from the constructor so that Nest hands out the proxy.
    return new Proxy(this, {
      get(target, prop) {
        const tx = unitOfWork.getStore()?.tx;
        if (tx && prop === '$transaction') return (work: unknown) => (Array.isArray(work) ? Promise.all(work) : (work as (t: Prisma.TransactionClient) => unknown)(tx));
        if (tx && prop in tx) return Reflect.get(tx, prop);
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
