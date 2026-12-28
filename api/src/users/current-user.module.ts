import { Global, Module } from '@nestjs/common';
import { CurrentUserService } from './current-user.service';

// @Global() for the same reason PrismaModule is: every future feature
// module (cards, purchases, refunds, ...) needs ownership checks, so
// every module should be able to inject CurrentUserService without
// importing this module explicitly.
@Global()
@Module({
  providers: [CurrentUserService],
  exports: [CurrentUserService],
})
export class CurrentUserModule {}
