import { createTRPCReact } from "@trpc/react-query";
import type { AppRouter } from "@servicehouse/backend";

export const trpc = createTRPCReact<AppRouter>();
