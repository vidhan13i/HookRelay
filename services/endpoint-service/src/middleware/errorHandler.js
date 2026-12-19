const errorHandler = (err, req, res, next) => {
    console.error(err);

    if (res.headersSent) {
        return next(err);
    }

    let statusCode = err.statusCode || 500;
    let message = err.message || "Internal Server Error";

    if (err.name === "ValidationError" || err.name === "CastError") {
        statusCode = 400;
        message = err.name === "ValidationError"
            ? "Validation failed"
            : "Invalid resource ID";
    }

    if (err.name === "MongoServerError" && err.code === 11000) {
        statusCode = 409;
        message = "Duplicate record";
    }

    res.status(statusCode).json({
        success: false,
        message: statusCode === 500
            ? "Internal Server Error"
            : message
    });
};

module.exports = errorHandler;