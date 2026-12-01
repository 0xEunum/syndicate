import * as React from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:not-disabled:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-follower hover:text-[#2b0a1c] active:bg-primary active:text-primary-foreground",
        outline:
          "border-follower/55 bg-background hover:border-follower hover:bg-accent hover:text-foreground active:border-primary active:bg-primary active:text-primary-foreground aria-expanded:border-primary aria-expanded:bg-accent dark:border-follower/55 dark:bg-input/30 dark:hover:border-follower dark:hover:bg-accent dark:active:bg-primary",
        secondary:
          "border-follower/55 bg-secondary text-secondary-foreground hover:border-follower hover:bg-accent active:bg-primary active:text-primary-foreground aria-expanded:bg-accent",
        ghost:
          "border-follower/55 hover:border-follower hover:bg-accent hover:text-foreground active:border-primary active:bg-primary active:text-primary-foreground aria-expanded:bg-accent",
        destructive:
          "border-warn bg-transparent text-highlight hover:bg-warn-surface active:bg-warn active:text-white focus-visible:border-warn focus-visible:ring-warn/30",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-11 gap-2 px-5 text-[15px] has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-9 gap-1.5 px-4 text-sm has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-13 gap-2 px-6 text-base has-data-[icon=inline-end]:pr-5 has-data-[icon=inline-start]:pl-5",
        icon: "size-11",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-9",
        "icon-lg": "size-13",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  render,
  nativeButton,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  // A Button that renders a link (render={<Link />}) must not claim native <button> semantics.
  const isNative = nativeButton ?? (!render || (React.isValidElement(render) && render.type === "button"))
  return (
    <ButtonPrimitive
      data-slot="button"
      render={render}
      nativeButton={isNative}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
