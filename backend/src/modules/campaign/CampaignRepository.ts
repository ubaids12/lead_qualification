import { Campaign, Prisma, PrismaClient, ProcessingStage, ProcessingState, ProcessingStatus } from '@prisma/client';
import { ListCampaignsQueryDTO, StoredCampaignAIConfig } from './CampaignDTOs';

export type CampaignWithStatus = Pick<
  Campaign,
  'id' | 'name' | 'status' | 'currentStage' | 'updatedAt'
> & {
  processingState: Pick<
    ProcessingState,
    | 'status'
    | 'currentStage'
    | 'isPaused'
    | 'pausedAtStage'
    | 'startedAt'
    | 'completedAt'
    | 'lastError'
    | 'updatedAt'
  > | null;
};

export class CampaignRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(data: {
    name: string;
    description?: string | null;
    organizationId?: string | null;
    aiConfig?: StoredCampaignAIConfig | null;
  }): Promise<Campaign> {
    return this.prisma.$transaction(async (tx) => {
      const campaign = await tx.campaign.create({
        data: {
          name: data.name,
          description: data.description ?? null,
          organizationId: data.organizationId ?? null,
          ...(data.aiConfig !== undefined
            ? {
                aiConfig:
                  data.aiConfig === null
                    ? Prisma.JsonNull
                    : (data.aiConfig as unknown as Prisma.InputJsonValue),
              }
            : {}),
        },
      });

      await tx.processingState.create({
        data: {
          campaignId: campaign.id,
          currentStage: ProcessingStage.CREATED,
          status: ProcessingStatus.IDLE,
        },
      });

      return campaign;
    });
  }

  public async findById(id: string): Promise<Campaign | null> {
    return this.prisma.campaign.findUnique({
      where: { id },
    });
  }

  public async findStatusById(id: string): Promise<CampaignWithStatus | null> {
    return this.prisma.campaign.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        status: true,
        currentStage: true,
        updatedAt: true,
        processingState: {
          select: {
            status: true,
            currentStage: true,
            isPaused: true,
            pausedAtStage: true,
            startedAt: true,
            completedAt: true,
            lastError: true,
            updatedAt: true,
          },
        },
      },
    });
  }

  public async findManyPaginated(
    query: ListCampaignsQueryDTO,
  ): Promise<{ items: Campaign[]; totalItems: number }> {
    const where: Prisma.CampaignWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.search) {
      where.name = {
        contains: query.search,
        mode: 'insensitive',
      };
    }

    const skip = (query.page - 1) * query.pageSize;

    const [totalItems, items] = await this.prisma.$transaction([
      this.prisma.campaign.count({ where }),
      this.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.pageSize,
      }),
    ]);

    return { items, totalItems };
  }

  public async update(
    id: string,
    data: {
      name?: string;
      description?: string | null;
      status?: Campaign['status'];
      aiConfig?: StoredCampaignAIConfig | null;
    },
  ): Promise<Campaign> {
    return this.prisma.campaign.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.aiConfig !== undefined
          ? {
              aiConfig:
                data.aiConfig === null
                  ? Prisma.JsonNull
                  : (data.aiConfig as unknown as Prisma.InputJsonValue),
            }
          : {}),
      },
    });
  }

  public async deleteById(id: string): Promise<void> {
    await this.prisma.campaign.delete({
      where: { id },
    });
  }
}
