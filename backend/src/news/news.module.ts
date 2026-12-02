import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { NewsController } from './news.controller';
import { NewsService } from './news.service';

@Module({
  controllers: [NewsController, EventsController],
  providers: [NewsService],
  exports: [NewsService],
})
export class NewsModule {}
