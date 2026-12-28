export type DashboardStatus = "missing" | "draft" | "published";

export interface DashboardDay {
	date: string;
	status: DashboardStatus;
	source?: "generated";
}

export interface AdminDashboard {
	today: string;
	catalog: {
		total: number;
		available: number;
		eligible: number;
		draft: number;
		archived: number;
	};
	consecutivePublishedDays: number;
	days: DashboardDay[];
}
