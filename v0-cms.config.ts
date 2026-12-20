import { z } from "zod";
import { defineCollection, defineConfig, fields } from "v0-cms/config";

export default defineConfig({
  collections: {
    support: defineCollection({
      label: "Support FAQs and policies",
      titleField: "title",
      schema: z.object({
        title: z.string().min(3).max(120),
        kind: z.enum(["faq", "policy"]).default("faq"),
        status: z.enum(["draft", "published"]).default("published"),
        updated: fields.date().optional(),
      }),
    }),
  },
});
