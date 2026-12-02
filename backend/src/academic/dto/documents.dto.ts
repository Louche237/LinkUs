import {
  DocumentStatus,
  DocumentTrustLevel,
  DocumentType,
  ExamSession,
  Semester,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class CreateDocumentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsEnum(DocumentType)
  documentType!: DocumentType;

  @IsOptional()
  @IsEnum(ExamSession)
  examSession?: ExamSession;

  @IsEnum(Semester)
  semester!: Semester;

  @IsUUID()
  subjectId!: string;

  @IsUUID()
  academicYearId!: string;

  @IsOptional()
  @IsEnum(DocumentTrustLevel)
  trustLevel?: DocumentTrustLevel;

  @IsOptional()
  @Transform(({ value }) => {
    if (Array.isArray(value)) {
      return value
        .map((item) => String(item).trim())
        .filter(Boolean)
        .slice(0, 10);
    }
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 10);
    }
    return [];
  })
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

export class QueryDocumentsDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  programId?: string;

  @IsOptional()
  @IsUUID()
  levelId?: string;

  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @IsOptional()
  @IsUUID()
  academicYearId?: string;

  @IsOptional()
  @IsEnum(Semester)
  semester?: Semester;

  @IsOptional()
  @IsEnum(DocumentType)
  documentType?: DocumentType;

  @IsOptional()
  @IsEnum(ExamSession)
  examSession?: ExamSession;

  @IsOptional()
  @IsEnum(DocumentTrustLevel)
  trustLevel?: DocumentTrustLevel;

  @IsOptional()
  @IsEnum(DocumentStatus)
  status?: DocumentStatus;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  mine?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsIn(['newest', 'oldest', 'downloads'])
  sortBy?: 'newest' | 'oldest' | 'downloads' = 'newest';
}

export class ValidateDocumentDto {
  @IsIn([
    DocumentStatus.APPROVED,
    DocumentStatus.REJECTED,
    DocumentStatus.ARCHIVED,
  ])
  decision!: 'APPROVED' | 'REJECTED' | 'ARCHIVED';

  @IsOptional()
  @IsEnum(DocumentTrustLevel)
  trustLevel?: DocumentTrustLevel;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
