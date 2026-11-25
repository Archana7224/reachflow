
import { Client } from "@elastic/elasticsearch";
import { env } from "./env";

export const elasticsearch = new Client({
  node: env.ELASTICSEARCH_URL,
});

export async function connectElasticsearch() {
  await elasticsearch.ping();
  console.log("Elasticsearch connected successfully");
}
