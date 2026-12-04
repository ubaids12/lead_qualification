import {
  CampaignPrompt,
  PrismaClient,
  PromptApprovalStatus,
  PromptType,
} from '@prisma/client';

export class PromptRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findManyByCampaign(campaignId: string): Promise<CampaignPrompt[]> {
    return this.prisma.campaignPrompt.findMany({
      where: { campaignId },
      orderBy: { promptType: 'asc' },
    });
  }

  public async findByCampaignAndType(
    campaignId: string,
    promptType: PromptType,
  ): Promise<CampaignPrompt | null> {
    return this.prisma.campaignPrompt.findUnique({
      where: {
        campaignId_promptType: { campaignId, promptType },
      },
    });
  }

  public async upsertGeneratedPrompts(
    campaignId: string,
    companyFitContent: string,
    titleFitContent: string,
  ): Promise<CampaignPrompt[]> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.campaignPrompt.findMany({ where: { campaignId } });
      const byType = new Map(existing.map((p) => [p.promptType, p]));

      const upsertOne = async (promptType: PromptType, content: string) => {
        const current = byType.get(promptType);
        return tx.campaignPrompt.upsert({
          where: { campaignId_promptType: { campaignId, promptType } },
          create: {
            campaignId,
            promptType,
            content,
            version: 1,
            approvalStatus: PromptApprovalStatus.DRAFT,
          },
          update: {
            content,
            version: (current?.version ?? 0) + 1,
            approvalStatus: PromptApprovalStatus.DRAFT,
            approvedAt: null,
          },
        });
      };

      const companyPrompt = await upsertOne(PromptType.COMPANY_FIT, companyFitContent);
      const titlePrompt = await upsertOne(PromptType.TITLE_FIT, titleFitContent);
      return [companyPrompt, titlePrompt];
    });
  }

  public async updateContent(
    campaignId: string,
    promptType: PromptType,
    content: string,
  ): Promise<CampaignPrompt> {
    const existing = await this.findByCampaignAndType(campaignId, promptType);
    if (!existing) {
      return this.prisma.campaignPrompt.create({
        data: {
          campaignId,
          promptType,
          content,
          version: 1,
          approvalStatus: PromptApprovalStatus.DRAFT,
        },
      });
    }

    return this.prisma.campaignPrompt.update({
      where: { id: existing.id },
      data: {
        content,
        version: existing.version + 1,
        approvalStatus: PromptApprovalStatus.DRAFT,
        approvedAt: null,
      },
    });
  }

  public async approveAll(campaignId: string): Promise<CampaignPrompt[]> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await tx.campaignPrompt.updateMany({
        where: { campaignId },
        data: {
          approvalStatus: PromptApprovalStatus.APPROVED,
          approvedAt: now,
        },
      });
      return tx.campaignPrompt.findMany({
        where: { campaignId },
        orderBy: { promptType: 'asc' },
      });
    });
  }
}
