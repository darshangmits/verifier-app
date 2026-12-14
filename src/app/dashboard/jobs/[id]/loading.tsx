import { CardSkeleton, LoadingRegion, PageHeaderSkeleton, TableSkeleton } from "@/components/app/skeletons";

export default function Loading() {
	return (
		<LoadingRegion label="Loading results">
			<PageHeaderSkeleton actions />
			<CardSkeleton lines={2} />
			<TableSkeleton rows={10} className="mt-3" />
		</LoadingRegion>
	);
}
