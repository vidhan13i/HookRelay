
const errorHandler = (err, req, res, next) => {
    console.error("Ingest Service Error:", err);

    if (err.name === "ValidationError" || err.name === "CastError") {
        return res.status(400).json({
            success: false,
            message: err.message
        });
    }

    if (err.code === 11000) {
        return res.status(409).json({
            success: false,
            message: "Duplicate record"
        });
    }

    const statusCode = err.statusCode || 500;

    return res.status(statusCode).json({
        success: false,
        message: statusCode === 500
            ? "Internal server error"
            : err.message
    });
};

module.exports = errorHandler;
