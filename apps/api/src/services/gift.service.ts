import { ObjectId } from 'mongodb';
import type {
  CreateGiftInput,
  GiftAccessControlInput,
  GiftBouquet,
  GiftLetter,
  GiftResponseDto,
  GiftVisual,
  PublicGiftLockedDto,
  PublicGiftUnlockedDto,
  UpdateGiftInput,
} from '@digital-flowers/domain';
import type { GiftAccessControlDocument, GiftDocument } from '../database/mongo.js';
import type { AuditLogRepository } from '../repositories/audit-log.repository.js';
import type { CatalogRepository } from '../repositories/catalog.repository.js';
import type { GiftRepository, UpdateGiftFields } from '../repositories/gift.repository.js';
import type { CryptoService } from './crypto.service.js';
import {
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
} from './errors.js';

const DEFAULT_MAX_UNLOCK_ATTEMPTS = 5;
const UNLOCK_LOCKOUT_MS = 15 * 60 * 1000;

function toGiftResponseDto(doc: GiftDocument): GiftResponseDto {
  if (doc._id === undefined) {
    throw new Error('Gift document missing _id');
  }
  const dto: GiftResponseDto = {
    id: doc._id.toHexString(),
    title: doc.title,
    status: doc.status,
    sceneTemplateSlug: doc.sceneTemplateSlug,
    bouquet: doc.bouquet,
    letter: doc.letter,
    visual: doc.visual,
    music: doc.music,
    accessControl: {
      mode: doc.accessControl.mode,
      ...(doc.accessControl.promptQuestion !== undefined
        ? { promptQuestion: doc.accessControl.promptQuestion }
        : {}),
      ...(doc.accessControl.maxAttempts !== undefined
        ? { maxAttempts: doc.accessControl.maxAttempts }
        : {}),
    },
    metrics: {
      openedCount: doc.metrics.openedCount,
      ...(doc.metrics.firstOpenedAt !== undefined
        ? { firstOpenedAt: doc.metrics.firstOpenedAt.toISOString() }
        : {}),
    },
    schemaVersion: doc.schemaVersion,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
  if (doc.recipientName !== undefined) {
    dto.recipientName = doc.recipientName;
  }
  if (doc.shareToken !== undefined) {
    dto.shareToken = doc.shareToken;
  }
  if (doc.publishedAt !== undefined) {
    dto.publishedAt = doc.publishedAt.toISOString();
  }
  return dto;
}

function toPublicUnlockedDto(doc: GiftDocument): PublicGiftUnlockedDto {
  const dto: PublicGiftUnlockedDto = {
    locked: false,
    title: doc.title,
    sceneTemplateSlug: doc.sceneTemplateSlug,
    bouquet: doc.bouquet,
    letter: doc.letter,
    visual: doc.visual,
    music: doc.music,
  };
  if (doc.recipientName !== undefined) {
    dto.recipientName = doc.recipientName;
  }
  if (doc.publishedAt !== undefined) {
    dto.publishedAt = doc.publishedAt.toISOString();
  }
  return dto;
}

export class GiftService {
  constructor(
    private readonly giftRepository: GiftRepository,
    private readonly catalogRepository: CatalogRepository,
    private readonly auditLogRepository: AuditLogRepository,
    private readonly cryptoService: CryptoService,
  ) {}

  async listByOwner(
    ownerIdHex: string,
    options: { limit?: number; offset?: number } = {},
  ): Promise<GiftResponseDto[]> {
    const ownerId = new ObjectId(ownerIdHex);
    const docs = await this.giftRepository.listByOwner(ownerId, {
      limit: options.limit ?? 50,
      offset: options.offset ?? 0,
    });
    return docs.map(toGiftResponseDto);
  }

  async getByIdForOwner(ownerIdHex: string, id: string): Promise<GiftResponseDto> {
    const ownerId = new ObjectId(ownerIdHex);
    const doc = await this.giftRepository.findByIdForOwner(id, ownerId);
    if (doc === null) {
      throw new NotFoundError('Gift not found');
    }
    return toGiftResponseDto(doc);
  }

  async create(ownerIdHex: string, input: CreateGiftInput): Promise<GiftResponseDto> {
    await this.verifyReferencesExist({
      sceneTemplateSlug: input.sceneTemplateSlug,
      bouquet: input.bouquet,
      letter: input.letter,
      visual: input.visual,
    });

    const accessControl = await this.buildAccessControlDocument(input.accessControl);
    const ownerId = new ObjectId(ownerIdHex);

    const doc = await this.giftRepository.create({
      ownerId,
      title: input.title,
      ...(input.recipientName !== undefined ? { recipientName: input.recipientName } : {}),
      status: 'draft',
      sceneTemplateSlug: input.sceneTemplateSlug,
      bouquet: input.bouquet,
      letter: input.letter,
      visual: input.visual,
      music: input.music ?? null,
      accessControl,
      metrics: { openedCount: 0 },
      schemaVersion: 1,
    });

    return toGiftResponseDto(doc);
  }

  async update(
    ownerIdHex: string,
    id: string,
    input: UpdateGiftInput,
  ): Promise<GiftResponseDto> {
    const ownerId = new ObjectId(ownerIdHex);
    const existing = await this.giftRepository.findByIdForOwner(id, ownerId);
    if (existing === null) {
      throw new NotFoundError('Gift not found');
    }

    await this.verifyReferencesExist({
      sceneTemplateSlug: input.sceneTemplateSlug ?? existing.sceneTemplateSlug,
      bouquet: input.bouquet ?? existing.bouquet,
      letter: input.letter ?? existing.letter,
      visual: input.visual ?? existing.visual,
    });

    const fields: UpdateGiftFields = {};
    if (input.title !== undefined) fields.title = input.title;
    if (input.recipientName !== undefined) fields.recipientName = input.recipientName;
    if (input.sceneTemplateSlug !== undefined) fields.sceneTemplateSlug = input.sceneTemplateSlug;
    if (input.bouquet !== undefined) fields.bouquet = input.bouquet;
    if (input.letter !== undefined) fields.letter = input.letter;
    if (input.visual !== undefined) fields.visual = input.visual;
    if (input.music !== undefined) fields.music = input.music;
    if (input.status !== undefined) fields.status = input.status;
    if (input.accessControl !== undefined) {
      fields.accessControl = await this.buildAccessControlDocument(input.accessControl);
    }

    const updated = await this.giftRepository.updateForOwner(id, ownerId, fields);
    if (updated === null) {
      throw new NotFoundError('Gift not found');
    }
    return toGiftResponseDto(updated);
  }

  async delete(ownerIdHex: string, id: string): Promise<void> {
    const ownerId = new ObjectId(ownerIdHex);
    const deleted = await this.giftRepository.deleteForOwner(id, ownerId);
    if (!deleted) {
      throw new NotFoundError('Gift not found');
    }
  }

  async publish(ownerIdHex: string, id: string): Promise<GiftResponseDto> {
    const ownerId = new ObjectId(ownerIdHex);
    const existing = await this.giftRepository.findByIdForOwner(id, ownerId);
    if (existing === null) {
      throw new NotFoundError('Gift not found');
    }

    const shareToken = existing.shareToken ?? this.cryptoService.generateOpaqueToken(32);
    const shareTokenHash = this.cryptoService.sha256Hex(shareToken);
    const updated = await this.giftRepository.updateForOwner(id, ownerId, {
      status: 'published',
      shareToken,
      shareTokenHash,
      publishedAt: existing.publishedAt ?? new Date(),
    });
    if (updated === null) {
      throw new NotFoundError('Gift not found');
    }
    await this.auditLogRepository.record({
      event: 'gift.publish',
      outcome: 'success',
      actorUserId: ownerIdHex,
      targetType: 'gift',
      targetId: id,
    });
    return toGiftResponseDto(updated);
  }

  async getPublicGift(
    shareToken: string,
  ): Promise<PublicGiftLockedDto | PublicGiftUnlockedDto> {
    const doc = await this.findPublishedGiftOrThrow(shareToken);

    if (doc.accessControl.mode === 'passcode') {
      return {
        locked: true,
        title: doc.title,
        promptQuestion: doc.accessControl.promptQuestion ?? 'Digite a palavra secreta',
      };
    }

    if (doc._id !== undefined) {
      await this.giftRepository.incrementOpenMetrics(
        doc._id,
        doc.metrics.firstOpenedAt !== undefined,
      );
    }
    return toPublicUnlockedDto(doc);
  }

  async unlockPublicGift(
    shareToken: string,
    passcode: string,
    ip?: string,
  ): Promise<PublicGiftUnlockedDto> {
    const doc = await this.findPublishedGiftOrThrow(shareToken);
    if (doc._id === undefined) {
      throw new NotFoundError('Gift not found');
    }

    if (doc.accessControl.mode !== 'passcode' || doc.accessControl.passcodeHash === undefined) {
      await this.giftRepository.incrementOpenMetrics(
        doc._id,
        doc.metrics.firstOpenedAt !== undefined,
      );
      return toPublicUnlockedDto(doc);
    }

    if (
      doc.accessControl.lockedUntil !== undefined &&
      doc.accessControl.lockedUntil.getTime() > Date.now()
    ) {
      await this.auditLogRepository.record({
        event: 'gift.unlock',
        outcome: 'blocked',
        targetType: 'gift',
        targetId: doc._id.toHexString(),
        ...(ip !== undefined ? { ip } : {}),
      });
      throw new TooManyRequestsError('Gift is temporarily locked due to too many failed attempts.');
    }

    const maxAttempts = doc.accessControl.maxAttempts ?? DEFAULT_MAX_UNLOCK_ATTEMPTS;
    const isValid = await this.cryptoService.verifySecret(
      doc.accessControl.passcodeHash,
      passcode,
    );

    if (!isValid) {
      await this.giftRepository.recordFailedUnlockAttempt(
        doc._id,
        maxAttempts,
        UNLOCK_LOCKOUT_MS,
      );
      await this.auditLogRepository.record({
        event: 'gift.unlock',
        outcome: 'failure',
        targetType: 'gift',
        targetId: doc._id.toHexString(),
        ...(ip !== undefined ? { ip } : {}),
      });

      if (doc.accessControl.failedUnlockAttempts + 1 >= maxAttempts) {
        throw new TooManyRequestsError('Maximum attempts exceeded. Gift temporarily locked.');
      }
      throw new UnauthorizedError('Incorrect passcode');
    }

    await this.giftRepository.resetUnlockAttempts(doc._id);
    await this.giftRepository.incrementOpenMetrics(
      doc._id,
      doc.metrics.firstOpenedAt !== undefined,
    );
    await this.auditLogRepository.record({
      event: 'gift.unlock',
      outcome: 'success',
      targetType: 'gift',
      targetId: doc._id.toHexString(),
      ...(ip !== undefined ? { ip } : {}),
    });

    return toPublicUnlockedDto(doc);
  }

  private async findPublishedGiftOrThrow(shareToken: string): Promise<GiftDocument> {
    const tokenHash = this.cryptoService.sha256Hex(shareToken);
    const doc = await this.giftRepository.findPublishedByShareTokenHash(tokenHash);
    if (doc === null) {
      throw new NotFoundError('Gift not found');
    }
    return doc;
  }

  private async buildAccessControlDocument(
    input: GiftAccessControlInput,
  ): Promise<GiftAccessControlDocument> {
    if (input.mode === 'link_only') {
      return {
        mode: 'link_only',
        failedUnlockAttempts: 0,
      };
    }

    const passcodeHash = await this.cryptoService.hashSecret(input.passcode);
    return {
      mode: 'passcode',
      promptQuestion: input.promptQuestion,
      passcodeHash,
      maxAttempts: input.maxAttempts ?? DEFAULT_MAX_UNLOCK_ATTEMPTS,
      failedUnlockAttempts: 0,
    };
  }

  private async verifyReferencesExist(refs: {
    sceneTemplateSlug: string;
    bouquet: GiftBouquet;
    letter: GiftLetter;
    visual: GiftVisual;
  }): Promise<void> {
    const sceneTemplate = await this.catalogRepository.findAssetByKindAndSlug(
      'scene_template',
      refs.sceneTemplateSlug,
    );
    if (sceneTemplate === null || !sceneTemplate.active) {
      throw new ValidationError(`Unknown or inactive scene template '${refs.sceneTemplateSlug}'`);
    }

    const wrap = await this.catalogRepository.findAssetByKindAndSlug(
      'wrap',
      refs.bouquet.wrapSlug,
    );
    if (wrap === null || !wrap.active) {
      throw new ValidationError(`Unknown or inactive wrap '${refs.bouquet.wrapSlug}'`);
    }

    const ribbon = await this.catalogRepository.findAssetByKindAndSlug(
      'ribbon',
      refs.bouquet.ribbonSlug,
    );
    if (ribbon === null || !ribbon.active) {
      throw new ValidationError(`Unknown or inactive ribbon '${refs.bouquet.ribbonSlug}'`);
    }

    const seal = await this.catalogRepository.findAssetByKindAndSlug('seal', refs.letter.sealSlug);
    if (seal === null || !seal.active) {
      throw new ValidationError(`Unknown or inactive seal '${refs.letter.sealSlug}'`);
    }

    const glyphSet = await this.catalogRepository.findAssetByKindAndSlug(
      'glyph_set',
      refs.visual.glyphSetSlug,
    );
    if (glyphSet === null || !glyphSet.active) {
      throw new ValidationError(`Unknown or inactive glyph set '${refs.visual.glyphSetSlug}'`);
    }

    const visualPalette = await this.catalogRepository.findAssetByKindAndSlug(
      'palette',
      refs.visual.paletteSlug,
    );
    if (visualPalette === null || !visualPalette.active) {
      throw new ValidationError(`Unknown or inactive palette '${refs.visual.paletteSlug}'`);
    }

    const checkedFlowers = new Set<string>();
    const checkedPalettes = new Set<string>([refs.visual.paletteSlug]);

    for (const item of refs.bouquet.items) {
      if (!checkedFlowers.has(item.flowerSlug)) {
        const flower = await this.catalogRepository.findFlowerBySlug(item.flowerSlug);
        if (flower === null || !flower.active) {
          throw new ValidationError(`Unknown or inactive flower '${item.flowerSlug}'`);
        }
        checkedFlowers.add(item.flowerSlug);
      }

      if (!checkedPalettes.has(item.paletteSlug)) {
        const palette = await this.catalogRepository.findAssetByKindAndSlug(
          'palette',
          item.paletteSlug,
        );
        if (palette === null || !palette.active) {
          throw new ValidationError(`Unknown or inactive palette '${item.paletteSlug}'`);
        }
        checkedPalettes.add(item.paletteSlug);
      }
    }
  }
}
