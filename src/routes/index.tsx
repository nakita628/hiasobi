import { createRoute } from "hono-client-router/factory";
import { Heading, Text } from "@/components/ui/text";

export default createRoute((c) =>
  c.render(
    <>
      <Heading>hiasobi</Heading>
      <Text>Hono JSX + hono-client-router のシンプルなサンプルです。</Text>
    </>,
  ),
);
