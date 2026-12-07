import { z } from "zod";

export const contactInputSchema = z.object({
  name: z
    .string({ error: "Enter your full name" })
    .trim()
    .min(1, { error: "Name is required" })
    .min(5, { error: "Name must be at least 5 characters long" }),
  email: z
    .string({ error: "Enter your email address" })
    .trim()
    .min(1, { error: "Email is required" })
    .email({ error: "Invalid email address" }),
  // password: z
  //   .string({ error: "Enter your password" })
  //   .trim()
  //   .min(1, { error: "Password is required" })
  //   .regex(
  //       /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/,
  //       {
  //           error:
  //             "Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character",
  //         },
  //       )
  //       .min(8, { error: "Password must be at least 8 characters long" }),
  message: z
    .string({ error: "Enter your message" })
    .min(1, { error: "Message is required" })
    .min(20, { error: "Tell us something fruitful. Something we can work on." })
});

export type ContactInput = z.infer<typeof contactInputSchema>;