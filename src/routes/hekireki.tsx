import { createRoute } from "hono-client-router/factory";
import { HekirekiView } from "@/features/hekireki/hekireki-view";

export default createRoute((c) =>
  c.render(<HekirekiView />, { title: "霹靂 | hiasobi", fullBleed: true }),
);
