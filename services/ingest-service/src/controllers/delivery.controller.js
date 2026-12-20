const { getDeliveries } = require("../services/delivery.service");

const listDeliveries = async (req, res) => {
    const result = await getDeliveries(req.user.userId, {
        status: req.query.status,
        limit: req.query.limit
    });

    return res.status(200).json({
        success: true,
        summary: result.summary,
        count: result.deliveries.length,
        deliveries: result.deliveries
    });
};

module.exports = {
    listDeliveries
};
