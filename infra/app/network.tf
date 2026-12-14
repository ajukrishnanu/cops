# ---------------------------------------------------------------------------------------------
# VPC across 2 Availability Zones:
#   public subnets  (10.20.0.0/24, 10.20.1.0/24)   ALB + Fargate tasks. Route to the Internet Gateway.
#   data subnets    (10.20.10.0/24, 10.20.11.0/24) RDS + ElastiCache. NO route to the internet at all.
#
# Cost decision: Fargate tasks live in public subnets (with a public IP, but their security group only
# accepts traffic from the ALB) so they can reach ECR / Secrets Manager / CloudWatch without a NAT
# gateway (~$32/month + data). Full production: private app subnets + NAT gateway or VPC endpoints.
# ---------------------------------------------------------------------------------------------

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true # needed for RDS/ElastiCache endpoint names to resolve inside the VPC
  tags                 = { Name = "${local.name}-vpc" }
}

# The VPC's default security group allows all traffic between its members. Strip it so nothing
# can accidentally use it (CIS benchmark recommendation).
resource "aws_default_security_group" "default" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-default-unused" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-igw" }
}

resource "aws_subnet" "public" {
  count             = length(local.azs)
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, count.index) # 10.20.0.0/24, 10.20.1.0/24
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-public-${local.azs[count.index]}", Tier = "public" }
}

resource "aws_subnet" "data" {
  count             = length(local.azs)
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, count.index + 10) # 10.20.10.0/24, 10.20.11.0/24
  availability_zone = local.azs[count.index]
  tags              = { Name = "${local.name}-data-${local.azs[count.index]}", Tier = "data" }
}

# A subnet is "public" only because its route table sends 0.0.0.0/0 to the Internet Gateway.
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${local.name}-public" }
}

resource "aws_route_table_association" "public" {
  count          = length(aws_subnet.public)
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# Only the implicit "local" route (inside the VPC): isolated subnets.
resource "aws_route_table" "data" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-data" }
}

resource "aws_route_table_association" "data" {
  count          = length(aws_subnet.data)
  subnet_id      = aws_subnet.data[count.index].id
  route_table_id = aws_route_table.data.id
}
