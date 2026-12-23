const adminDashboardClients = new Set();

export const addAdminDashboardClient = (response) => {
    adminDashboardClients.add(response);
    response.on('close', () => adminDashboardClients.delete(response));
};

export const notifyAdminDashboardChanged = () => {
    const message = `event: dashboard_changed\ndata: {}\n\n`;
    for (const response of adminDashboardClients) {
        if (response.destroyed || response.writableEnded) {
            adminDashboardClients.delete(response);
            continue;
        }
        response.write(message);
    }
};
