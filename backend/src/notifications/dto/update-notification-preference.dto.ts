import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateNotificationPreferenceDto {
  @IsOptional()
  @IsBoolean()
  officialAnnouncements?: boolean;

  @IsOptional()
  @IsBoolean()
  academicUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  eventReminders?: boolean;

  @IsOptional()
  @IsBoolean()
  commentReplies?: boolean;

  @IsOptional()
  @IsBoolean()
  emailDigest?: boolean;
}
