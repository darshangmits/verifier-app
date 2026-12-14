import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function AdminNotFound() {
	return (
		<div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
			<p className="font-mono text-sm font-semibold text-primary">404</p>
			<h1 className="text-lg font-semibold">Not found</h1>
			<p className="text-sm text-muted-foreground">This user was deleted, or the link is mistyped.</p>
			<Link href="/admin/users" className={buttonVariants({ variant: "outline" })}>Go to Users</Link>
		</div>
	);
}
