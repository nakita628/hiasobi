import { createRoute } from "hono-client-router/factory";
import { TakibiView } from "@/features/takibi/takibi-view";

export default createRoute((c) =>
  c.render(<TakibiView />, { title: "焚き火 | hiasobi", fullBleed: true }),
);
