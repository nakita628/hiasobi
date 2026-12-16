import { createRoute } from "hono-client-router/factory";
import { ContactForm } from "@/features/contact/contact-form";

export default createRoute((c) => c.render(<ContactForm />));
