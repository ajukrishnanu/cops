# ---------------------------------------------------------------------------------------------
# Application Load Balancer in front of the API tasks.
# Only CloudFront may use it:
#   1. its security group only admits CloudFront's IP ranges, and
#   2. requests must carry a secret X-Origin-Verify header that only our distribution adds;
#      anything else gets 403 (blocks other people's CloudFront distributions too).
# No custom domain here, so the ALB listens on HTTP; viewers still get HTTPS at CloudFront.
# Production: domain + ACM certificate on the ALB, CloudFront -> ALB over HTTPS.
# ---------------------------------------------------------------------------------------------

resource "random_password" "origin_verify" {
  length  = 40
  special = false
}

resource "aws_lb" "api" {
  name                       = "${local.name}-alb"
  load_balancer_type         = "application"
  internal                   = false
  security_groups            = [aws_security_group.alb.id]
  subnets                    = aws_subnet.public[*].id # one per AZ: survives an AZ outage
  drop_invalid_header_fields = true
  idle_timeout               = 60
}

resource "aws_lb_target_group" "api" {
  name                 = "${local.name}-api"
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip" # Fargate tasks register by their private IP (awsvpc networking)
  vpc_id               = aws_vpc.main.id
  deregistration_delay = 30 # seconds to drain in-flight requests from a stopping task

  health_check {
    path                = "/api/health/live"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.api.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "from_cloudfront" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 10

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }

  condition {
    http_header {
      http_header_name = "X-Origin-Verify"
      values           = [random_password.origin_verify.result]
    }
  }
}
