import { logger } from "./logger.js";
import { JsonObject, parseCompanyUniversalName, saveDebugJson, VoyagerClient } from "./utils.js";

export interface CompanyIdentity {
  universalName: string;
  entityUrn?: string;
  companyId?: string;
  name?: string;
}

interface CompanyLookupResponse {
  elements?: unknown[];
  data?: {
    "*elements"?: unknown[];
  };
  included?: unknown[];
}

export async function resolveCompany(client: VoyagerClient, companyUrl: string): Promise<CompanyIdentity> {
  const universalName = parseCompanyUniversalName(companyUrl);
  const data = await client.getJson<CompanyLookupResponse>("/organization/companies", {
    params: {
      decorationId: "com.linkedin.voyager.deco.organization.web.WebFullCompanyMain-12",
      q: "universalName",
      universalName,
    },
  });

  await saveDebugJson("raw", `company-${universalName}`, data);

  const first = firstCompanyElement(data);
  if (!first) {
    logger.warn("company lookup returned no elements", { event: "missing_fields", universalName });
    return { universalName };
  }

  const entityUrn = typeof first.entityUrn === "string" ? first.entityUrn : undefined;
  const companyId = entityUrn?.split(":").at(-1);
  const name = typeof first.name === "string" ? first.name : undefined;

  return { universalName, entityUrn, companyId, name };
}

function firstCompanyElement(data: CompanyLookupResponse): JsonObject | undefined {
  if (Array.isArray(data.elements) && isObject(data.elements[0])) {
    return data.elements[0];
  }

  const urn = Array.isArray(data.data?.["*elements"]) ? data.data?.["*elements"]?.find((value): value is string => typeof value === "string") : undefined;
  if (!urn || !Array.isArray(data.included)) {
    return undefined;
  }

  const match = data.included.find((item) => isObject(item) && item.entityUrn === urn);
  return isObject(match) ? match : undefined;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
