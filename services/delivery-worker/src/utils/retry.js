
const RETRY_DELAYS = [
    60 * 1000,       // 1 minute
    5 * 60 * 1000,   // 5 minutes
    30 * 60 * 1000,  // 30 minutes
    2 * 60 * 60 * 1000 // 2 hours
];

const getRetryDelay = (attemptNumber) => {
    const index = Math.min(
        attemptNumber - 1,
        RETRY_DELAYS.length - 1
    );

    return RETRY_DELAYS[index];
};

module.exports = {
    getRetryDelay
};
