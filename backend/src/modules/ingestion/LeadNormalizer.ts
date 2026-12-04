import { IngestionErrorType } from '@prisma/client';

export interface NormalizedCompanyInput {
  normalizedKey: string;
  normalizedName: string;
  rawName: string;
  domain: string | null;
  industry: string | null;
  employeeCountRaw: string | null;
}

export interface NormalizedLeadInput {
  email: string;
  normalizedEmail: string;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  normalizedTitle: string | null;
  rowNumber: number;
  rawData: Record<string, string>;
  company: NormalizedCompanyInput | null;
}

export type NormalizeRowResult =
  | { ok: true; lead: NormalizedLeadInput }
  | { ok: false; errorType: IngestionErrorType; errorMessage: string };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'icloud.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'live.com',
  'msn.com',
]);

const LEGAL_SUFFIX_REGEX = /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|bv)\b\.?/gi;

export class LeadNormalizer {
  public normalizeRow(rowNumber: number, rawData: Record<string, string>): NormalizeRowResult {
    const mapped = this.buildCaseInsensitiveLookup(rawData);

    const rawEmail = this.pickField(mapped, [
      'email',
      'email_address',
      'email address',
      'work_email',
      'work email',
      'email_business',
      'email business',
      'business_email',
      'business email',
      'e-mail',
    ]);
    if (!rawEmail) {
      return {
        ok: false,
        errorType: IngestionErrorType.BLANK_EMAIL,
        errorMessage: 'Email is blank',
      };
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (normalizedEmail.length > 320 || !EMAIL_REGEX.test(normalizedEmail)) {
      return {
        ok: false,
        errorType: IngestionErrorType.INVALID_EMAIL,
        errorMessage: `Invalid email address: "${rawEmail}"`,
      };
    }

    const firstName = this.pickField(mapped, ['first_name', 'firstname', 'first name', 'fname']);
    const lastName = this.pickField(mapped, ['last_name', 'lastname', 'last name', 'lname']);
    const jobTitle = this.pickField(mapped, ['title', 'job_title', 'job title', 'role', 'position']);
    const normalizedTitle = jobTitle ? this.normalizeTitle(jobTitle) : null;

    const company = this.normalizeCompany(mapped, normalizedEmail);

    return {
      ok: true,
      lead: {
        email: rawEmail.trim().slice(0, 320),
        normalizedEmail,
        firstName: firstName ? firstName.slice(0, 120) : null,
        lastName: lastName ? lastName.slice(0, 120) : null,
        jobTitle: jobTitle ? jobTitle.slice(0, 255) : null,
        normalizedTitle: normalizedTitle ? normalizedTitle.slice(0, 255) : null,
        rowNumber,
        rawData,
        company,
      },
    };
  }

  public normalizeTitle(title: string): string {
    return title.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  public normalizeCompanyName(name: string): string {
    const cleaned = name
      .toLowerCase()
      .replace(LEGAL_SUFFIX_REGEX, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || name.trim().toLowerCase();
  }

  public normalizeDomain(rawDomain: string): string | null {
    let value = rawDomain.trim().toLowerCase();
    if (!value) {
      return null;
    }
    value = value.replace(/^https?:\/\//, '');
    value = value.replace(/^www\./, '');
    value = value.split('/')[0]?.split(':')[0]?.trim() ?? '';
    if (!value || !value.includes('.')) {
      return null;
    }
    return value.slice(0, 255);
  }

  private normalizeCompany(
    mapped: Map<string, string>,
    normalizedEmail: string,
  ): NormalizedCompanyInput | null {
    const rawCompanyName = this.pickField(mapped, [
      'company',
      'company_name',
      'company name',
      'organization',
      'account',
    ]);
    const rawDomain = this.pickField(mapped, [
      'domain',
      'company_domain',
      'company domain',
      'website',
      'company_website',
      'company website',
    ]);
    const industry = this.pickField(mapped, [
      'industry',
      'company_industry',
      'company industry',
      'sector',
    ]);
    const employeeCountRaw = this.pickField(mapped, [
      'employees',
      'employee_count',
      'company_employee_count',
      'company employee count',
      'company_size',
      'company size',
      'headcount',
    ]);

    let domain = rawDomain ? this.normalizeDomain(rawDomain) : null;
    if (!domain) {
      const emailDomain = normalizedEmail.split('@')[1] ?? '';
      if (emailDomain && !FREE_EMAIL_DOMAINS.has(emailDomain)) {
        domain = emailDomain;
      }
    }

    if (!rawCompanyName && !domain) {
      return null;
    }

    const displayRawName = (rawCompanyName ?? domain ?? 'Unknown').slice(0, 255);
    const normalizedName = this.normalizeCompanyName(rawCompanyName ?? domain ?? 'unknown').slice(
      0,
      255,
    );
    const normalizedKey = domain
      ? `domain:${domain}`.slice(0, 255)
      : `name:${normalizedName}`.slice(0, 255);

    return {
      normalizedKey,
      normalizedName,
      rawName: displayRawName,
      domain,
      industry: industry ? industry.slice(0, 150) : null,
      employeeCountRaw: employeeCountRaw ? employeeCountRaw.slice(0, 60) : null,
    };
  }

  private buildCaseInsensitiveLookup(rawData: Record<string, string>): Map<string, string> {
    const map = new Map<string, string>();
    for (const [key, value] of Object.entries(rawData)) {
      const normalizedKey = key.trim().toLowerCase();
      if (normalizedKey && typeof value === 'string') {
        map.set(normalizedKey, value.trim());
      }
    }
    return map;
  }

  private pickField(mapped: Map<string, string>, candidates: string[]): string | null {
    for (const key of candidates) {
      const val = mapped.get(key);
      if (val && val.length > 0) {
        return val;
      }
    }
    return null;
  }
}
